import { normalizeIsraeliCityName } from "./cities";
import { CBS_LOCALITY_REGION_ROWS } from "./israeliLocalityRegions";

/** The broad geographic groups exposed by the CRM advanced search. */
export const ISRAELI_SEARCH_REGIONS = [
  { id: "north", label: "צפון הארץ" },
  { id: "center", label: "מרכז הארץ" },
  { id: "south", label: "דרום הארץ" },
] as const;

export type IsraeliSearchRegion = (typeof ISRAELI_SEARCH_REGIONS)[number]["id"];

/**
 * Offline locality coverage: all 1,490 named/coded rows in the official CBS
 * "קובץ יישובים 2024" worksheet, retrieved 2026-12-08 from:
 * https://www.cbs.gov.il/he/publications/doclib/2019/ishuvim/bycode2024.xlsx
 * SHA-256: 5c7fc1648eff672fc2466459a18890ec6858cdd673414a13d1fa62b60aca4484
 *
 * Exact Hebrew names, official transliterations and official English names
 * come from shared/israeliLocalityRegions.ts. That generated module records
 * source metadata, row count, district counts and the regeneration script.
 * This includes CBS institutions, tribal entries and other geographic rows;
 * presence/absence of population is not used to invent or exclude a region.
 *
 * Search policy, based only on CBS district codes:
 *   2 Northern + 3 Haifa -> north
 *   1 Jerusalem + 4 Central + 5 Tel Aviv -> center
 *   6 Southern -> south
 *   7 Judea and Samaria -> center (explicit three-region product grouping,
 *     not a claim that CBS calls this area the Central district).
 * Thus Hadera is north and Gan Yavne is center under this district policy.
 * Unknown/missing districts and cross-region ambiguous aliases remain null.
 * No coordinates, routing, distance estimates or runtime lookup are involved.
 */
const REGION_BY_DISTRICT: Readonly<Record<number, IsraeliSearchRegion>> = {
  1: "center",
  2: "north",
  3: "north",
  4: "center",
  5: "center",
  6: "south",
  7: "center",
};

/**
 * Whole-name normalization only; never substring/fuzzy matching. Formatting
 * variants include Unicode accents/nikkud, bidi marks, spaces, hyphens and
 * quote styles. Compact spelling is allowed, but still requires a complete
 * dictionary key. Parenthetical qualifiers are kept to distinguish localities
 * such as טייבה and טייבה (בעמק). A terminal CBS footnote asterisk is ignored.
 */
function localityLookupKey(city: string): string {
  return city
    .normalize("NFKD")
    .replace(/[\u0300-\u036f\u0591-\u05bd\u05bf-\u05c5\u05c7]/g, "")
    .replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, "")
    .toLowerCase()
    .replace(/[׳״'"‘’“”`]/g, "")
    .replace(/[\u05be\-_/\u2010-\u2015.]+/g, " ")
    .replace(/\*+\s*$/, "")
    .replace(/קריית/g, "קרית")
    .replace(/תקווה/g, "תקוה")
    .replace(/\s+/g, "")
    .trim();
}

const REGION_BY_LOCALITY_KEY = new Map<string, IsraeliSearchRegion | null>();

function addLocalityAlias(alias: string | null, region: IsraeliSearchRegion | null): void {
  if (!alias) return;
  const key = localityLookupKey(alias);
  if (!key) return;
  // An unknown district taints its key; a conflicting district's broad region
  // also blocks its key. Neither can be rescued by another spelling/alias.
  if (REGION_BY_LOCALITY_KEY.has(key) && REGION_BY_LOCALITY_KEY.get(key) !== region) {
    REGION_BY_LOCALITY_KEY.set(key, null);
  } else if (!REGION_BY_LOCALITY_KEY.has(key)) {
    REGION_BY_LOCALITY_KEY.set(key, region);
  }
}

for (const [, hebrewName, districtCode, transliteration, englishName] of CBS_LOCALITY_REGION_ROWS) {
  const region = districtCode === null ? null : REGION_BY_DISTRICT[districtCode] ?? null;
  addLocalityAlias(hebrewName, region);
  addLocalityAlias(transliteration, region);
  addLocalityAlias(englishName, region);
}

/**
 * Exact bridges between existing CITY_DB canonical spellings/short names and
 * the CBS names. Old names are kept for previously entered city values.
 * These aliases inherit their target's official district, never CITY_DB.region.
 * Newe Yaraq and Hod HaSharon are separate CBS localities, not aliases.
 */
const OFFICIAL_NAME_BRIDGES: ReadonlyArray<readonly [string, string]> = [
  ["תל אביב", "תל אביב-יפו"],
  ["יהוד", "יהוד-מונוסון"],
  ["מודיעין", "מודיעין-מכבים-רעות"],
  ["נצרת עילית", "נוף הגליל"],
  ["נצרת עלית", "נוף הגליל"],
  ["יוקנעם", "יקנעם עילית"],
  ["יקנעם", "יקנעם עילית"],
  ["פרדס חנה", "פרדס חנה-כרכור"],
  ["זיכרון יעקב", "זכרון יעקב"],
  ["הרצליה", "הרצלייה"],
  ["נהריה", "נהרייה"],
];

for (const [alias, officialName] of OFFICIAL_NAME_BRIDGES) {
  addLocalityAlias(alias, REGION_BY_LOCALITY_KEY.get(localityLookupKey(officialName)) ?? null);
}

function resolveWholeLocality(city: string): IsraeliSearchRegion | null {
  const key = localityLookupKey(city);
  if (!key) return null;
  // Check .has separately: a present null is deliberately blocked, not absent.
  if (REGION_BY_LOCALITY_KEY.has(key)) return REGION_BY_LOCALITY_KEY.get(key) ?? null;

  // Reuse curated English aliases without changing the scoring city database.
  const canonicalName = normalizeIsraeliCityName(city);
  return canonicalName
    ? REGION_BY_LOCALITY_KEY.get(localityLookupKey(canonicalName)) ?? null
    : null;
}

/**
 * Returns a CBS-district-based broad region for a known whole locality name.
 * Null/empty/unknown/non-Israeli input always returns null, never "center".
 * Comma composites (e.g. "נווה ירק, הוד השרון") resolve only if EVERY nonempty
 * component independently resolves to the SAME region. Unknown components,
 * empty components or cross-region composites return null, so a known suffix
 * cannot make an unknown location leak into the selected-region filter.
 */
export function getIsraeliSearchRegion(city: string | null | undefined): IsraeliSearchRegion | null {
  if (typeof city !== "string" || !city.trim()) return null;

  if (!city.includes(",")) return resolveWholeLocality(city);

  const parts = city.split(",");
  let compositeRegion: IsraeliSearchRegion | null = null;
  for (const part of parts) {
    const region = resolveWholeLocality(part);
    if (!region || (compositeRegion !== null && compositeRegion !== region)) return null;
    compositeRegion = region;
  }
  return compositeRegion;
}

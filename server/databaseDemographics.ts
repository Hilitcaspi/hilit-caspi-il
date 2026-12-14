import { and, eq } from "drizzle-orm";
import { singles } from "../drizzle/schema";
import { getDb } from "./db";
import { getIsraeliSearchRegion } from "../shared/israeliSearchRegions";
import {
  databaseDemographicsFiltersSchema,
  demographicsPercent,
  DEMOGRAPHICS_POPULATION,
  DEMOGRAPHICS_GENDERS,
  DEMOGRAPHICS_REGIONS,
  DEMOGRAPHICS_EDUCATION,
  DEMOGRAPHICS_RELIGIOSITY,
  DEMOGRAPHICS_MARITAL_STATUS,
  DEMOGRAPHICS_DNA,
  DEMOGRAPHICS_SHABBAT,
  DEMOGRAPHICS_AGE_BANDS,
  DEMOGRAPHICS_HEIGHT_BANDS,
  type DatabaseDemographicsFilters,
  type DatabaseDemographicsSummary,
  type DemographicsBucket,
  type DemographicsCount,
} from "../shared/databaseDemographics";

/** No identifiers or contact details are needed even in the internal projection. */
export type DatabaseDemographicsProfile = {
  isActive: boolean;
  isPaid: boolean;
  isSeed: boolean;
  gender: string | null;
  age: number | null;
  height: number | null;
  city: string | null;
  maritalStatus: string | null;
  dnaType: string | null;
  education: string | null;
  religiosity: string | null;
  shomerShabbat: boolean | null;
};
function enumKey(
  value: string | null,
  options: readonly { key: string }[]
): string {
  return options.some(
    option => option.key !== "unknown" && option.key === value
  )
    ? value!
    : "unknown";
}
function validInteger(
  value: number | null,
  min: number,
  max: number
): number | null {
  return typeof value === "number" &&
    Number.isInteger(value) &&
    value >= min &&
    value <= max
    ? value
    : null;
}
function numericBand(
  value: number | null,
  bands: readonly { key: string; min: number; max: number }[]
): string {
  return value === null
    ? "unknown"
    : (bands.find(
        band => band.key !== "unknown" && value >= band.min && value <= band.max
      )?.key ?? "unknown");
}
function within(value: number | null, min?: number, max?: number): boolean {
  return (
    (min === undefined && max === undefined) ||
    (value !== null &&
      (min === undefined || value >= min) &&
      (max === undefined || value <= max))
  );
}

/** All summaries use this same complete snapshot. No sampling, limit, or joins. */
export function aggregateDatabaseDemographics(
  profiles: readonly DatabaseDemographicsProfile[],
  input: DatabaseDemographicsFilters = { regions: [] },
  calculatedAt = Date.now()
): DatabaseDemographicsSummary {
  const filters = databaseDemographicsFiltersSchema.parse(input);
  // Exactly matches calculateMatchmakingMetrics activeSingles (not subscription or match eligibility).
  const base = profiles.filter(
    profile => profile.isActive && profile.isPaid && !profile.isSeed
  );
  const normalized = base.map(profile => ({
    gender: enumKey(profile.gender, DEMOGRAPHICS_GENDERS),
    age: validInteger(profile.age, 18, 120),
    height: validInteger(profile.height, 120, 250),
    region: getIsraeliSearchRegion(profile.city) ?? "unknown",
    maritalStatus: enumKey(profile.maritalStatus, DEMOGRAPHICS_MARITAL_STATUS),
    dnaStyle: enumKey(profile.dnaType, DEMOGRAPHICS_DNA),
    education: enumKey(profile.education, DEMOGRAPHICS_EDUCATION),
    religiosity: enumKey(profile.religiosity, DEMOGRAPHICS_RELIGIOSITY),
    shomerShabbat:
      profile.shomerShabbat === true
        ? "yes"
        : profile.shomerShabbat === false
          ? "no"
          : "unknown",
  }));
  const selected = normalized.filter(
    profile =>
      (!filters.gender || profile.gender === filters.gender) &&
      within(profile.age, filters.minAge, filters.maxAge) &&
      within(profile.height, filters.minHeight, filters.maxHeight) &&
      (!filters.regions.length ||
        filters.regions.includes(
          profile.region as DatabaseDemographicsFilters["regions"][number]
        )) &&
      (!filters.religiosity || profile.religiosity === filters.religiosity) &&
      (!filters.education || profile.education === filters.education) &&
      (!filters.shomerShabbat ||
        profile.shomerShabbat === filters.shomerShabbat)
  );
  const countValue = (count: number): DemographicsCount => ({
    count,
    percent: demographicsPercent(count, selected.length),
  });
  const buckets = (
    options: readonly { key: string; label: string }[],
    keyOf: (profile: (typeof selected)[number]) => string
  ): DemographicsBucket[] => {
    const counts = new Map<string, number>();
    for (const profile of selected) {
      const key = keyOf(profile);
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    return options.map(option => ({
      key: option.key,
      label: option.label,
      ...countValue(counts.get(option.key) ?? 0),
    }));
  };
  const ageByGender = DEMOGRAPHICS_AGE_BANDS.map(band => {
    const inBand = selected.filter(
      profile => numericBand(profile.age, DEMOGRAPHICS_AGE_BANDS) === band.key
    );
    return {
      key: band.key,
      label: band.label,
      ...countValue(inBand.length),
      female: countValue(
        inBand.filter(profile => profile.gender === "female").length
      ),
      male: countValue(
        inBand.filter(profile => profile.gender === "male").length
      ),
      unknown: countValue(
        inBand.filter(profile => profile.gender === "unknown").length
      ),
    };
  });
  return {
    population: DEMOGRAPHICS_POPULATION,
    calculatedAt,
    baseCount: base.length,
    filteredCount: selected.length,
    percentOfBase: demographicsPercent(selected.length, base.length),
    filters,
    gender: buckets(DEMOGRAPHICS_GENDERS, profile => profile.gender),
    ageByGender,
    height: buckets(DEMOGRAPHICS_HEIGHT_BANDS, profile =>
      numericBand(profile.height, DEMOGRAPHICS_HEIGHT_BANDS)
    ),
    regions: buckets(DEMOGRAPHICS_REGIONS, profile => profile.region),
    maritalStatus: buckets(
      DEMOGRAPHICS_MARITAL_STATUS,
      profile => profile.maritalStatus
    ),
    dnaStyle: buckets(DEMOGRAPHICS_DNA, profile => profile.dnaStyle),
    education: buckets(DEMOGRAPHICS_EDUCATION, profile => profile.education),
    religiosity: buckets(
      DEMOGRAPHICS_RELIGIOSITY,
      profile => profile.religiosity
    ),
    shomerShabbat: buckets(
      DEMOGRAPHICS_SHABBAT,
      profile => profile.shomerShabbat
    ),
  };
}

export async function getDatabaseDemographics(
  input: DatabaseDemographicsFilters
): Promise<DatabaseDemographicsSummary> {
  const db = await getDb();
  if (!db) throw new Error("Demographics unavailable");
  const snapshot = await db
    .select({
      isActive: singles.isActive,
      isPaid: singles.isPaid,
      isSeed: singles.isSeed,
      gender: singles.gender,
      age: singles.age,
      height: singles.height,
      city: singles.city,
      maritalStatus: singles.maritalStatus,
      dnaType: singles.dnaType,
      education: singles.education,
      religiosity: singles.religiosity,
      shomerShabbat: singles.shomerShabbat,
    })
    .from(singles)
    .where(
      and(
        eq(singles.isSeed, false),
        eq(singles.isPaid, true),
        eq(singles.isActive, true)
      )
    );
  return aggregateDatabaseDemographics(snapshot, input, Date.now());
}

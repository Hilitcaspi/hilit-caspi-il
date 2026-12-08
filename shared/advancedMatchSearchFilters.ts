import { getIsraeliSearchRegion, type IsraeliSearchRegion } from "./israeliSearchRegions";

export type AdvancedMatchSearchFilterProfile = {
  shomerShabbat?: boolean | null;
  city?: string | null;
};

export type AdvancedMatchSearchFilters = {
  shabbatOnly: boolean;
  regions: readonly IsraeliSearchRegion[];
  city?: string;
};

/** Display filters only: never change saved preferences, consent or match scores. */
export function matchesAdvancedMatchSearchFilters(
  profile: AdvancedMatchSearchFilterProfile,
  filters: AdvancedMatchSearchFilters,
): boolean {
  // Explicit individual observance only, never infer it from religion or city.
  if (filters.shabbatOnly && profile.shomerShabbat !== true) return false;

  if (filters.regions.length > 0) {
    const region = getIsraeliSearchRegion(profile.city);
    if (!region || !filters.regions.includes(region)) return false;
  }

  // An explicit city narrows the chosen regions; neither filter cancels the other.
  const citySearch = filters.city?.trim().toLocaleLowerCase();
  if (citySearch && !profile.city?.toLocaleLowerCase().includes(citySearch)) return false;
  return true;
}

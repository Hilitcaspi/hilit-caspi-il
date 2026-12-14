import { matchesProfileName, normalizeProfileName } from "./profileNameSearch";

export type SearchableInactiveProfile = {
  id: number;
  firstName?: string | null;
  lastName?: string | null;
  email?: string | null;
  phone?: string | null;
};

function localPhoneDigits(digits: string): string {
  return digits.replace(/^00972/, "").replace(/^972/, "").replace(/^0/, "");
}

/** Local display search only. The caller supplies the complete inactive list. */
export function filterInactiveProfiles<T extends SearchableInactiveProfile>(profiles: readonly T[], query: string): T[] {
  const normalized = normalizeProfileName(query);
  if (!normalized) return [...profiles];
  const phoneQuery = /^[+\d\s().-]+$/.test(normalized) ? normalized.replace(/\D/g, "") : "";
  const localQuery = localPhoneDigits(phoneQuery);
  return profiles.filter(profile => {
    if (matchesProfileName(profile, normalized)) return true;
    if (normalizeProfileName(profile.email).includes(normalized)) return true;
    if (!phoneQuery) return false;
    const digits = String(profile.phone || "").replace(/\D/g, "");
    if (!digits) return false;
    const local = localPhoneDigits(digits);
    const variants = [digits, local, local ? `0${local}` : "", local ? `972${local}` : ""];
    return variants.some(value => value.includes(phoneQuery) || (localQuery.length > 0 && value.includes(localQuery)));
  });
}

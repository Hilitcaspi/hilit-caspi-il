export const HANUKKAH80_CODE = "HANUKKAH80";
export const HANUKKAH80_PRODUCTS = ["guide", "course"] as const;
export const HANUKKAH80_EXPIRES_AT = Date.parse("2026-12-15T23:59:59.999+02:00");

export function isHanukkah80Code(code?: string | null): boolean {
  return code?.trim().toUpperCase() === HANUKKAH80_CODE;
}

export function isHanukkah80Product(product?: string | null): product is "guide" | "course" {
  return product === "guide" || product === "course";
}

/** This offer alone uses exact agorot, preserving legacy whole-shekel offers. */
export function hanukkah80Price(basePrice: number): number {
  return Math.max(1, Math.round(Math.round(basePrice * 100) * 20 / 100) / 100);
}

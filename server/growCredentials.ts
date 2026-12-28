/** Server-only Grow configuration. Never persist or log resolved credential values. */
export const GROW_CREDENTIAL_VERSION = "grow-2026-12-28";
export const GROW_PAGE_ASSOCIATIONS = {
  database: "GROW_PAGE_CODE_DATABASE",
  guide: "GROW_PAGE_CODE_GUIDE",
  course: "GROW_PAGE_CODE_COURSE",
  coaching: "GROW_PAGE_CODE_COACHING",
  coaching_mas: "GROW_PAGE_CODE_COACHING_MAS",
  session: "GROW_PAGE_CODE_SESSION",
  personal_matchmaking: "GROW_PAGE_CODE_PERSONAL_MATCHMAKING",
  bundle_tubav: "GROW_PAGE_CODE_DATABASE",
  bundle_new_year: "GROW_PAGE_CODE_DATABASE",
  bundle_november: "GROW_PAGE_CODE_DATABASE",
  match_boost: "GROW_PAGE_CODE_MATCH_BOOST",
  live_october: "GROW_PAGE_CODE_LIVE_OCTOBER",
  plus: "GROW_PAGE_CODE_PLUS",
} as const;
export type GrowCredentialProduct = keyof typeof GROW_PAGE_ASSOCIATIONS;
export type GrowCredentialContext = {
  credentialVersion: string;
  userAssociation: "GROW_USER_ID" | "GROW_PLUS_USER_ID";
  pageAssociation: typeof GROW_PAGE_ASSOCIATIONS[GrowCredentialProduct];
};
export function safeGrowCredential(value: unknown): value is string {
  return typeof value === "string" && /^[A-Za-z0-9_-]{1,200}$/.test(value);
}
export function safeGrowOpaqueIdentifier(value: unknown): value is string {
  return typeof value === "string" && /^[A-Za-z0-9_-]{1,255}$/.test(value);
}
/** Wallet create replies may contain a hash%base64 auth code, not a process token. */
export function safeGrowAuthCode(value: unknown): value is string {
  // Require absolute end of input; `$` alone also permits a final line terminator.
  return typeof value === "string" && value.length <= 512
    && /^[A-Za-z0-9_-]{1,200}(?:%[A-Za-z0-9+/_-]{1,128}={0,2})?(?![\s\S])/.test(value);
}
export function safeGrowTransactionIdentifiers(transactionId: unknown, transactionToken: unknown): boolean {
  return typeof transactionId === "string" && /^\d{3,30}$/.test(transactionId)
    && typeof transactionToken === "string" && /^[A-Za-z0-9_-]{12,200}$/.test(transactionToken);
}
/** Resolve afresh for create/inquiry/approve; no stale module-level credential snapshot. */
export function resolveGrowCredentials(product: string, options: { diagnosticTest?: boolean } = {}) {
  if (!Object.prototype.hasOwnProperty.call(GROW_PAGE_ASSOCIATIONS, product)) return null;
  const providerProduct = product === "plus" && options.diagnosticTest ? "database" : product as GrowCredentialProduct;
  const userAssociation: GrowCredentialContext["userAssociation"] = providerProduct === "plus" ? "GROW_PLUS_USER_ID" : "GROW_USER_ID";
  let pageAssociation = GROW_PAGE_ASSOCIATIONS[providerProduct];
  const userId = process.env[userAssociation]?.trim();
  let pageCode = process.env[pageAssociation]?.trim();
  // Only an absent one-off page may use the database Wallet page. Invalid values
  // fail closed; recurring Plus never falls back to any Wallet configuration.
  if (!pageCode && providerProduct !== "plus") {
    pageAssociation = "GROW_PAGE_CODE_DATABASE";
    pageCode = process.env[pageAssociation]?.trim();
  }
  if (!safeGrowCredential(userId) || !safeGrowCredential(pageCode)) return null;
  return { userId, pageCode, credentialVersion: GROW_CREDENTIAL_VERSION, userAssociation, pageAssociation };
}
/** Only association NAMES and a version marker are safe to store with a checkout. */
export function getGrowCredentialContext(product: string, options: { diagnosticTest?: boolean } = {}): GrowCredentialContext | null {
  const credentials = resolveGrowCredentials(product, options);
  if (!credentials) return null;
  const { credentialVersion, userAssociation, pageAssociation } = credentials;
  return { credentialVersion, userAssociation, pageAssociation };
}
export function isCurrentGrowCredentialVersion(version: unknown): boolean {
  return version === GROW_CREDENTIAL_VERSION;
}

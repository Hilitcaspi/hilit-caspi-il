export type GrowSdkHost = {
  growPayment?: {
    init?: unknown;
    renderPaymentOptions?: unknown;
  };
};

/**
 * The official SDK exposes init and renderPaymentOptions publicly. Private
 * globals from the retired local loader are neither required nor trusted.
 * The caller must still complete its bounded init before creating a process.
 */
export function isGrowPaymentRendererReady(host: GrowSdkHost): boolean {
  try {
    return typeof host.growPayment?.init === "function"
      && typeof host.growPayment?.renderPaymentOptions === "function";
  } catch {
    return false;
  }
}

/** Expiry/transport errors are not authoritative proof that no charge occurred. */
export function isGrowPaymentOutcomeUnknown(response: unknown): boolean {
  try {
    return /outcome_unknown|timeout|network|fetch failed|Failed to fetch|מצב התשלום|נגמר\s+הזמן\s+לתשלום|פג\s+תוקף\s+התשלום|העסקה\s+כבר\s+בוצעה|התשלום\s+כבר\s+בוצע|already\s+(?:paid|charged|performed|processed)|payment[\s_-]*not[\s_-]*completed/i.test(
      JSON.stringify(response) || "",
    );
  } catch {
    return true;
  }
}

export type GrowWalletComputedStyle = {
  display?: string;
  visibility?: string;
  opacity?: string;
};

/** Grow may create the wallet DOM shell while keeping it fully hidden. */
export function isGrowWalletVisible(style: GrowWalletComputedStyle | null): boolean {
  if (!style) return false;
  return style.display !== "none"
    && style.visibility !== "hidden"
    && style.opacity !== "0";
}

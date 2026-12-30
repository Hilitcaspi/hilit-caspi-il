const TRANSIENT_NETWORK_MESSAGES = [
  "failed to fetch",
  "fetch failed",
  "networkerror",
  "network request failed",
  "load failed",
];

function readErrorMessage(error: unknown): string {
  if (typeof error === "string") return error;
  if (error instanceof Error) return error.message;
  if (error && typeof error === "object" && "message" in error) {
    const message = (error as { message?: unknown }).message;
    if (typeof message === "string") return message;
  }
  return "";
}

function isTemporaryHtmlResponseError(error: unknown): boolean {
  if (error instanceof DOMException && error.name === "AbortError") return false;

  const message = readErrorMessage(error).toLowerCase();
  return (
    message.includes("unexpected token '<'") &&
    message.includes("<!doctype") &&
    message.includes("not valid json")
  );
}

export function isTransientNetworkError(error: unknown): boolean {
  if (error instanceof DOMException && error.name === "AbortError") return false;

  const message = readErrorMessage(error).toLowerCase();
  return (
    isTemporaryHtmlResponseError(error) ||
    TRANSIENT_NETWORK_MESSAGES.some(fragment => message.includes(fragment))
  );
}

export function shouldRetryTransientQuery(
  failureCount: number,
  error: unknown
): boolean {
  return failureCount < 2 && isTransientNetworkError(error);
}

export function transientQueryRetryDelay(
  attemptIndex: number,
  error?: unknown
): number {
  // Preview can serve its HTML placeholder until the dev server is ready.
  // Two retries at 2s and 4s cover startup without retrying indefinitely.
  if (isTemporaryHtmlResponseError(error)) {
    return Math.min(2_000 * 2 ** attemptIndex, 4_000);
  }
  return Math.min(400 * 2 ** attemptIndex, 1_200);
}

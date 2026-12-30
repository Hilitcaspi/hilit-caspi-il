import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { QueryClient } from "@tanstack/react-query";
import { createTRPCUntypedClient, httpBatchLink, httpLink, TRPCClientError } from "@trpc/client";
import superjson from "superjson";
import {
  isTransientNetworkError,
  shouldRetryTransientQuery,
  transientQueryRetryDelay,
} from "../client/src/lib/queryRetry";
import fs from "node:fs";
import path from "node:path";

const HTML_PARSE_MESSAGE = `Unexpected token '<', "<!DOCTYPE "... is not valid JSON`;

describe("tRPC transient network retry", () => {
  it("recognizes browser and fetch network failures", () => {
    expect(isTransientNetworkError(new Error("Failed to fetch"))).toBe(true);
    expect(isTransientNetworkError(new Error("TypeError: fetch failed"))).toBe(true);
    expect(isTransientNetworkError("NetworkError when attempting to fetch resource")).toBe(true);
  });

  it("does not retry authorization, application, or aborted requests", () => {
    expect(isTransientNetworkError(new Error("UNAUTHORIZED"))).toBe(false);
    expect(isTransientNetworkError(new Error("Invalid profile"))).toBe(false);
    expect(isTransientNetworkError(new DOMException("Cancelled", "AbortError"))).toBe(false);
  });

  it("retries a transient query at most twice with a bounded delay", () => {
    const error = new Error("Failed to fetch");
    expect(shouldRetryTransientQuery(0, error)).toBe(true);
    expect(shouldRetryTransientQuery(1, error)).toBe(true);
    expect(shouldRetryTransientQuery(2, error)).toBe(false);
    expect(shouldRetryTransientQuery(0, new Error("FORBIDDEN"))).toBe(false);
    expect(transientQueryRetryDelay(0)).toBe(400);
    expect(transientQueryRetryDelay(1)).toBe(800);
    expect(transientQueryRetryDelay(5)).toBe(1_200);
    expect(transientQueryRetryDelay(0, error)).toBe(400);
    expect(transientQueryRetryDelay(1, error)).toBe(800);
  });

  it("recognizes the reported HTML parse error wrapped by real tRPC", () => {
    const error = TRPCClientError.from(new SyntaxError(HTML_PARSE_MESSAGE));
    expect(isTransientNetworkError(error)).toBe(true);
    expect(shouldRetryTransientQuery(0, error)).toBe(true);
    expect(shouldRetryTransientQuery(1, error)).toBe(true);
    expect(shouldRetryTransientQuery(2, error)).toBe(false);
    expect(transientQueryRetryDelay(0, error)).toBe(2_000);
    expect(transientQueryRetryDelay(1, error)).toBe(4_000);
    expect(transientQueryRetryDelay(5, error)).toBe(4_000);
    expect(isTransientNetworkError({ message: HTML_PARSE_MESSAGE.toUpperCase() })).toBe(true);
  });

  it.each([
    new SyntaxError("Unexpected end of JSON input"),
    new SyntaxError(`Unexpected token '<', "<html>" is not valid JSON`),
    new SyntaxError(`Unexpected token 'x', "<!DOCTYPE "... is not valid JSON`),
    new SyntaxError(`Unexpected token '<', "<!DOCTYPE "...`),
    new Error("UNAUTHORIZED"),
    new Error("FORBIDDEN"),
    new Error("Invalid profile"),
    new DOMException(HTML_PARSE_MESSAGE, "AbortError"),
    null,
    { message: 42 },
  ])("does not broaden retries to unrelated errors: %s", error => {
    expect(isTransientNetworkError(error)).toBe(false);
    expect(shouldRetryTransientQuery(0, error)).toBe(false);
    expect(transientQueryRetryDelay(0, error)).toBe(400);
  });

  it("applies the same query-only policy globally and to auth.me without hiding final errors", () => {
    const projectRoot = path.resolve(import.meta.dirname, "..");
    const mainSource = fs.readFileSync(path.join(projectRoot, "client/src/main.tsx"), "utf8");
    const authSource = fs.readFileSync(path.join(projectRoot, "client/src/_core/hooks/useAuth.ts"), "utf8");

    expect(mainSource).toContain("retry: shouldRetryTransientQuery");
    expect(mainSource).toContain("retryDelay: transientQueryRetryDelay");
    expect(authSource).toContain("retry: shouldRetryTransientQuery");
    expect(authSource).toContain("retryDelay: transientQueryRetryDelay");
    expect(authSource).not.toContain("retry: false");
    expect(mainSource).not.toMatch(/mutations\s*:\s*\{[^}]*retry/s);
    expect(mainSource).toContain('event.action.type === "error"');
    expect(mainSource).toContain('console.error("[API Query Error]", error)');
    expect(mainSource).toContain('console.error("[API Mutation Error]", error)');
    expect(mainSource).toContain('url: "/api/trpc"');
  });
});

describe.each(["batch", "single"] as const)("real tRPC %s transport recovery", transport => {
  const clients = new Set<QueryClient>();

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(0));
  });

  afterEach(() => {
    for (const client of clients) client.clear();
    clients.clear();
    vi.useRealTimers();
  });

  function setup(readyAfter: number, networkFailure = false) {
    const requests: { time: number; method: string }[] = [];
    const fetchMock = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
      requests.push({ time: Date.now(), method: init?.method ?? "GET" });
      if (Date.now() < readyAfter) {
        if (networkFailure) throw new TypeError("Failed to fetch");
        return new Response("<!DOCTYPE html><html><body>Preview starting</body></html>", {
          status: 200,
          headers: { "content-type": "text/html" },
        });
      }
      const payload = { result: { data: superjson.serialize({ status: "ready" }) } };
      return new Response(JSON.stringify(transport === "batch" ? [payload] : payload), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    });
    const linkOptions = {
      url: "https://preview.test/api/trpc",
      transformer: superjson,
      fetch: fetchMock,
    };
    const rpc = createTRPCUntypedClient({
      links: [transport === "batch" ? httpBatchLink(linkOptions) : httpLink(linkOptions)],
    });
    const client = new QueryClient({
      defaultOptions: {
        queries: {
          retry: shouldRetryTransientQuery,
          retryDelay: transientQueryRetryDelay,
          gcTime: Infinity,
        },
      },
    });
    clients.add(client);
    const finalErrors: unknown[] = [];
    client.getQueryCache().subscribe(event => {
      if (event.type === "updated" && event.action.type === "error") {
        finalErrors.push(event.query.state.error);
      }
    });
    return { rpc, client, requests, finalErrors };
  }

  it("recovers from one HTML response to JSON without emitting a final query error", async () => {
    const { rpc, client, requests, finalErrors } = setup(1_500);
    const result = client.fetchQuery({ queryKey: ["auth.me"], queryFn: () => rpc.query("auth.me") });
    await vi.advanceTimersByTimeAsync(3_000);
    expect(await result).toEqual({ status: "ready" });
    expect(requests).toHaveLength(2);
    expect(requests.every(request => request.method === "GET")).toBe(true);
    expect(finalErrors).toEqual([]);
    expect(client.getQueryState(["auth.me"])?.status).toBe("success");
  });

  it("covers the observed 4.5-second startup window without changing loading into a terminal error", async () => {
    const { rpc, client, requests, finalErrors } = setup(4_500);
    const result = client.fetchQuery({ queryKey: ["auth.me"], queryFn: () => rpc.query("auth.me") });
    await vi.advanceTimersByTimeAsync(1_999);
    expect(requests).toHaveLength(1);
    expect(client.getQueryState(["auth.me"])?.status).toBe("pending");
    expect(finalErrors).toEqual([]);
    await vi.advanceTimersByTimeAsync(101);
    expect(requests).toHaveLength(2);
    expect(finalErrors).toEqual([]);
    await vi.advanceTimersByTimeAsync(4_000);
    expect(await result).toEqual({ status: "ready" });
    expect(requests).toHaveLength(3);
    expect(requests[1].time - requests[0].time).toBeGreaterThanOrEqual(2_000);
    expect(requests[2].time - requests[1].time).toBeGreaterThanOrEqual(4_000);
    expect(finalErrors).toEqual([]);
  });

  it("keeps persistent HTML failures bounded and emits the final tRPC error once", async () => {
    const { rpc, client, requests, finalErrors } = setup(Infinity);
    const result = client.fetchQuery({ queryKey: ["auth.me"], queryFn: () => rpc.query("auth.me") }).catch(error => error);
    await vi.advanceTimersByTimeAsync(7_000);
    const error = await result;
    expect(error).toBeInstanceOf(TRPCClientError);
    expect(isTransientNetworkError(error)).toBe(true);
    expect(requests).toHaveLength(3);
    expect(finalErrors).toEqual([error]);
    expect(client.getQueryState(["auth.me"])?.status).toBe("error");
    await vi.advanceTimersByTimeAsync(10_000);
    expect(requests).toHaveLength(3);
  });

  it("preserves the shorter existing network retry schedule", async () => {
    const { rpc, client, requests, finalErrors } = setup(1_000, true);
    const result = client.fetchQuery({ queryKey: ["auth.me"], queryFn: () => rpc.query("auth.me") });
    await vi.advanceTimersByTimeAsync(1_500);
    expect(await result).toEqual({ status: "ready" });
    expect(requests).toHaveLength(3);
    expect(requests[1].time - requests[0].time).toBeGreaterThanOrEqual(400);
    expect(requests[1].time - requests[0].time).toBeLessThan(410);
    expect(requests[2].time - requests[1].time).toBeGreaterThanOrEqual(800);
    expect(requests[2].time - requests[1].time).toBeLessThan(810);
    expect(finalErrors).toEqual([]);
  });

  it("does not replay a mutation after an HTML response", async () => {
    const { rpc, client, requests } = setup(Infinity);
    const mutation = client.getMutationCache().build(client, {
      mutationFn: () => rpc.mutation("test.write"),
    });
    const result = mutation.execute(undefined).catch(error => error);
    await vi.advanceTimersByTimeAsync(7_000);
    expect(await result).toBeInstanceOf(TRPCClientError);
    expect(requests).toHaveLength(1);
    expect(requests[0].method).toBe("POST");
    expect(mutation.state.status).toBe("error");
  });
});

import { trpc } from "@/lib/trpc";
import { HelmetProvider } from "react-helmet-async";
import { COOKIE_NAME, UNAUTHED_ERR_MSG } from '@shared/const';
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { httpBatchLink, httpLink, splitLink, TRPCClientError } from "@trpc/client";
import { createRoot } from "react-dom/client";
import superjson from "superjson";
import App from "./App";
import { getLoginUrl } from "./const";
import "./index.css";
import { initBehaviorTracker } from "@/lib/behaviorTracker";
import {
  shouldRetryTransientQuery,
  transientQueryRetryDelay,
} from "@/lib/queryRetry";
import { disableNativeScrollRestoration, resetViewportScroll } from "@/lib/scrollNavigation";
import { isClickMapPath } from "@shared/clickMapPrivacy";

// Do this before React and lazy pages render, not after browser restoration.
if (!["matchbyhilit.com", "www.matchbyhilit.com"].includes(window.location.hostname)) {
  disableNativeScrollRestoration();
  resetViewportScroll();
}

// Initialize behavior tracking (Hotjar-style)
if (!isClickMapPath(window.location.pathname)) initBehaviorTracker();

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: shouldRetryTransientQuery,
      retryDelay: transientQueryRetryDelay,
    },
  },
});

const redirectToLoginIfUnauthorized = (error: unknown) => {
  if (!(error instanceof TRPCClientError)) return;
  if (typeof window === "undefined") return;

  const isUnauthorized = error.message === UNAUTHED_ERR_MSG;

  if (!isUnauthorized) return;

  // Don't redirect if user is on team login page or has team token
  if (window.location.pathname.startsWith("/team/")) return;
  if (document.cookie.includes("team_token")) return;
  if (localStorage.getItem("team_token")) return;

  window.location.href = getLoginUrl();
};

queryClient.getQueryCache().subscribe(event => {
  if (event.type === "updated" && event.action.type === "error") {
    const error = event.query.state.error;
    redirectToLoginIfUnauthorized(error);
    if (!isClickMapPath(window.location.pathname)) console.error("[API Query Error]", error);
  }
});

queryClient.getMutationCache().subscribe(event => {
  if (event.type === "updated" && event.action.type === "error") {
    const error = event.mutation.state.error;
    redirectToLoginIfUnauthorized(error);
    if (!isClickMapPath(window.location.pathname)) console.error("[API Mutation Error]", error);
  }
});

const trpcTransportOptions = {
  url: "/api/trpc",
  transformer: superjson,
  headers() {
        // Preview auto-login fallback: when the browser blocks iframe cookies
        // (Safari ITP / private browsing / WebView), the runtime mirrors the
        // session into sessionStorage so we can forward it as a Bearer token.
        // The regular OAuth cookie flow keeps working and takes priority server-side.
        try {
          const raw = sessionStorage.getItem("manus-cookie");
          if (raw) {
            const prefix = `${COOKIE_NAME}=`;
            const pair = raw.split(";").find(s => s.trim().startsWith(prefix));
            const token = pair?.trim().slice(prefix.length);
            if (token) {
              return { Authorization: `Bearer ${token}` };
            }
          }
        } catch {
          // sessionStorage unavailable
        }
        // Team member token fallback (mobile browsers may not send HttpOnly cookies)
        try {
          const teamToken = localStorage.getItem("team_token");
          if (teamToken) {
            return { "x-team-token": teamToken };
          }
        } catch {}
        // Also check non-httpOnly cookie (set by form-based login)
        try {
          const cookieMatch = document.cookie.match(/team_token_js=([^;]+)/);
          if (cookieMatch?.[1]) {
            return { "x-team-token": cookieMatch[1] };
          }
        } catch {}
        return {};
  },
  fetch(input: RequestInfo | URL, init?: RequestInit) {
    return globalThis.fetch(input, {
      ...(init ?? {}),
      credentials: "include",
    });
  },
};

const trpcClient = trpc.createClient({
  links: [
    splitLink({
      // Large CRM reads must not wait behind unrelated batched requests.
      condition: op => op.context.skipBatch === true,
      true: httpLink(trpcTransportOptions),
      false: httpBatchLink(trpcTransportOptions),
    }),
  ],
});

createRoot(document.getElementById("root")!).render(
  <HelmetProvider>
    <trpc.Provider client={trpcClient} queryClient={queryClient}>
      <QueryClientProvider client={queryClient}>
        <App />
      </QueryClientProvider>
    </trpc.Provider>
  </HelmetProvider>
);

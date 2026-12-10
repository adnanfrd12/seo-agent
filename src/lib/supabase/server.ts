import "server-only";
import { cache } from "react";
import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";
import { timedFetch } from "./timing";

/**
 * Per-request Supabase client acting as the signed-in user (RLS applies).
 * `headers` are forwarded to PostgREST; the dashboard uses x-resource-<provider> to scope RPCs
 * to one property/site (see migration 20261014000009).
 */
export const createClient = cache(async (headers?: Record<string, string>) => {
  const cookieStore = await cookies();
  return createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
    {
      global: { ...(headers && Object.keys(headers).length > 0 ? { headers } : {}), ...(timedFetch() ? { fetch: timedFetch() } : {}) },
      cookies: {
        getAll: () => cookieStore.getAll(),
        setAll(list) {
          try {
            list.forEach(({ name, value, options }) => cookieStore.set(name, value, options));
          } catch {
            // called from a Server Component; the proxy refreshes the session instead
          }
        },
      },
    },
  );
});

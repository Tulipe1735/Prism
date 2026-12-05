import { useCallback, useEffect, useMemo, useState } from "react";
import { type ApiClient, createApiClient, errorMessage } from "./api.ts";
import { clearToken, readToken, signInPath } from "./auth-token.ts";

/** Inlined at build time; empty when the deployment forgot it. */
// Next inlines only the literal `process.env.NEXT_PUBLIC_*` expression into browser code.
// eslint-disable-next-line node/prefer-global/process
export const SERVER_URL = process.env.NEXT_PUBLIC_PRISM_SERVER_URL ?? "";

/** Sends the stored session token; a rejected token returns the user to sign-in. */
export function useApi(): ApiClient {
  return useMemo(
    () =>
      createApiClient({
        baseUrl: SERVER_URL,
        getToken: async () => readToken(),
        onUnauthorized: () => {
          clearToken();
          location.replace(signInPath(location.pathname + location.search));
        },
      }),
    [],
  );
}

/** For the account pages, which run without a session. */
export function usePublicApi(): ApiClient {
  return useMemo(
    () => createApiClient({ baseUrl: SERVER_URL, getToken: async () => null }),
    [],
  );
}

export interface Resource<T> {
  data: T | null;
  error: string | null;
  reload: () => Promise<void>;
  /** Apply a change the Server already confirmed, without refetching. */
  update: (change: (data: T | null) => T | null) => void;
}

/** Loads `load` on mount and on `reload`; keeps the last good data across failures. */
export function useResource<T>(load: () => Promise<T>): Resource<T> {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const reload = useCallback(async () => {
    try {
      setData(await load());
      setError(null);
    } catch (caught) {
      setError(errorMessage(caught));
    }
  }, [load]);
  useEffect(() => {
    void reload();
  }, [reload]);
  return { data, error, reload, update: setData };
}

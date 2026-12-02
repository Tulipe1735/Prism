import { useAuth } from "@clerk/nextjs";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { type ApiClient, createApiClient, errorMessage } from "./api.ts";

/** Inlined at build time; empty when the deployment forgot it. */
// Next inlines only the literal `process.env.NEXT_PUBLIC_*` expression into browser code.
// eslint-disable-next-line node/prefer-global/process
export const SERVER_URL = process.env.NEXT_PUBLIC_PRISM_SERVER_URL ?? "";

/** One client for the page's lifetime; each request asks Clerk for a fresh token. */
export function useApi(): ApiClient {
  const { getToken } = useAuth();
  const latest = useRef(getToken);
  useEffect(() => {
    latest.current = getToken;
  });
  return useMemo(
    () => createApiClient({ baseUrl: SERVER_URL, getToken: () => latest.current() }),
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

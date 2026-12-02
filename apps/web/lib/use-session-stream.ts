import type { SessionEvent, SessionId, SessionView } from "@prism/protocol";
import { useEffect, useReducer, useState } from "react";
import { type ApiClient, errorMessage } from "./api.ts";
import {
  reduceSessionEvent,
  type SessionState,
  sessionStateFromView,
} from "./session-state.ts";

export type Connection =
  | { state: "connecting" }
  | { state: "open" }
  | { state: "reconnecting"; message: string }
  | { state: "failed"; message: string };

type Action = SessionEvent | { type: "snapshot"; view: SessionView };

function reduce(state: SessionState | null, action: Action): SessionState | null {
  if (action.type === "snapshot") return sessionStateFromView(action.view);
  return state && reduceSessionEvent(state, action);
}

/** The live state of one session: its snapshot, then every pushed event on top. */
export function useSessionStream(
  api: ApiClient,
  id: SessionId,
): { state: SessionState | null; connection: Connection; reconnect: () => void } {
  const [state, dispatch] = useReducer(reduce, null);
  const [connection, setConnection] = useState<Connection>({ state: "connecting" });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setConnection({ state: "connecting" });
    api
      .streamSessionEvents(id, {
        signal: controller.signal,
        onOpen: async () => {
          dispatch({ type: "snapshot", view: await api.getSession(id) });
          setConnection({ state: "open" });
        },
        onEvent: dispatch,
        onRetry: (error) =>
          setConnection({ state: "reconnecting", message: error.message }),
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted) {
          setConnection({ state: "failed", message: errorMessage(error) });
        }
      });
    return () => controller.abort();
  }, [api, id, attempt]);

  return { state, connection, reconnect: () => setAttempt((n) => n + 1) };
}

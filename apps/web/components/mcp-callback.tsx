"use client";

import { useState } from "react";
import { errorMessage } from "../lib/api.ts";
import { plainButtonClass, primaryButtonClass } from "../lib/ui.ts";
import { SERVER_URL, useApi } from "../lib/use-api.ts";
import { CenteredPage } from "./prism-mark.tsx";

export function McpCallback({ code, state }: { code?: string; state?: string }) {
  const api = useApi();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function complete(): Promise<void> {
    if (!code || !state) return;
    setBusy(true);
    try {
      await api.completeMcp({ code, state });
      location.replace("/");
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setBusy(false);
    }
  }
  return (
    <CenteredPage title="远程 MCP 授权">
      <div className="flex flex-col items-center gap-4 text-center">
        {SERVER_URL && code && state ? (
          <button
            type="button"
            className={`${primaryButtonClass} w-full`}
            disabled={busy}
            onClick={() => void complete()}
          >
            完成授权
          </button>
        ) : (
          <p className="text-[15px] text-muted">
            授权已取消或回调缺少参数。请返回工作台重新授权。
          </p>
        )}
        {error && (
          <p role="alert" className="text-sm break-all text-danger">
            {error}
          </p>
        )}
        <a className={plainButtonClass} href="/">
          返回工作台
        </a>
      </div>
    </CenteredPage>
  );
}

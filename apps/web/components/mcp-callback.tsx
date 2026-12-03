"use client";

import { useState } from "react";
import { errorMessage } from "../lib/api.ts";
import { SERVER_URL, useApi } from "../lib/use-api.ts";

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
    <main className="mx-auto max-w-lg space-y-4 p-6">
      <h1 className="text-lg font-medium">远程 MCP 授权</h1>
      {SERVER_URL && code && state ? (
        <button
          type="button"
          className="rounded-lg bg-accent px-4 py-2 text-accent-foreground"
          disabled={busy}
          onClick={() => void complete()}
        >
          完成授权
        </button>
      ) : (
        <p>授权已取消或回调缺少参数。请返回工作台重新授权。</p>
      )}
      {error && (
        <p role="alert" className="text-danger">
          {error}
        </p>
      )}
      <a className="block text-accent" href="/">
        返回工作台
      </a>
    </main>
  );
}

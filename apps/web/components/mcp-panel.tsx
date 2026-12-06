import type { ApiClient } from "../lib/api.ts";
import { AddMcpConnection } from "@prism/protocol";
import { useState } from "react";
import { errorMessage } from "../lib/api.ts";
import {
  fieldLabelClass,
  inputClass,
  plainButtonClass,
  secondaryButtonClass,
} from "../lib/ui.ts";
import { useResource } from "../lib/use-api.ts";
import { GroupedSection } from "./grouped-section.tsx";
import { Segmented } from "./segmented.tsx";

const AUTH_OPTIONS = [
  { value: "oauth", label: "OAuth" },
  { value: "bearer", label: "Bearer Token" },
] as const;

export function McpPanel({ api }: { api: ApiClient }) {
  const connections = useResource(api.listMcp);
  const [name, setName] = useState("");
  const [url, setUrl] = useState("");
  const [auth, setAuth] = useState<"oauth" | "bearer">("oauth");
  const [token, setToken] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  async function act(run: () => Promise<void>): Promise<void> {
    setBusy(true);
    setError("");
    setMessage("");
    try {
      await run();
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setBusy(false);
    }
  }

  return (
    <GroupedSection title="远程 MCP">
      <form
        className="flex flex-col gap-3 p-4"
        onSubmit={(event) => {
          event.preventDefault();
          void act(async () => {
            const data = AddMcpConnection.safeParse({
              name: name.trim(),
              url: url.trim(),
              auth,
              token: token.trim(),
            });
            if (!data.success)
              throw new Error("请填写名称、HTTPS 地址和所需的 Bearer Token。");
            const connection = await api.addMcp(data.data);
            setToken("");
            setName("");
            setUrl("");
            await connections.reload();
            if (connection.auth === "oauth") setMessage("已添加。请点击「授权」。");
          });
        }}
      >
        <label className={fieldLabelClass}>
          名称
          <input
            className={inputClass}
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
        </label>
        <label className={fieldLabelClass}>
          MCP 地址
          <input
            className={inputClass}
            type="url"
            inputMode="url"
            autoCapitalize="off"
            autoCorrect="off"
            spellCheck={false}
            value={url}
            onChange={(event) => setUrl(event.target.value)}
          />
        </label>
        <div className={fieldLabelClass}>
          <span className="mb-1.5 block">认证</span>
          <Segmented
            label="认证"
            options={AUTH_OPTIONS}
            value={auth}
            onChange={setAuth}
          />
        </div>
        {auth === "bearer" && (
          <label className={fieldLabelClass}>
            令牌
            <input
              className={inputClass}
              type="password"
              autoComplete="off"
              value={token}
              onChange={(event) => setToken(event.target.value)}
            />
          </label>
        )}
        <button className={secondaryButtonClass} disabled={busy}>
          添加连接
        </button>
      </form>
      {(error || connections.error) && (
        <p
          role="alert"
          className="border-t border-border px-4 py-3 text-sm text-danger"
        >
          {error || connections.error}
        </p>
      )}
      {message && (
        <p role="status" className="border-t border-border px-4 py-3 text-sm">
          {message}
        </p>
      )}
      {connections.data && connections.data.length > 0 && (
        <ul className="divide-y divide-border border-t border-border">
          {connections.data.map((connection) => (
            <li key={connection.id} className="px-4 py-3">
              <div className="flex items-center gap-2">
                <span
                  aria-hidden
                  className={`size-2 shrink-0 rounded-full ${connection.connected ? "bg-success" : "bg-muted/50"}`}
                />
                <p className="min-w-0 flex-1 truncate text-[15px] font-semibold">
                  {connection.name}
                </p>
                <span
                  className={`shrink-0 text-[13px] ${connection.connected ? "text-success" : "text-muted"}`}
                >
                  {connection.connected ? "已连接" : "未连接"}
                </span>
              </div>
              <p className="mt-0.5 font-mono text-xs break-all text-muted">
                {connection.url}
              </p>
              <div className="mt-1 flex flex-wrap gap-x-5">
                {connection.auth === "oauth" && (
                  <button
                    type="button"
                    className={plainButtonClass}
                    disabled={busy}
                    onClick={() =>
                      void act(async () => {
                        const { authorizationUrl } = await api.authorizeMcp(
                          connection.id,
                        );
                        location.assign(authorizationUrl);
                      })
                    }
                  >
                    授权
                  </button>
                )}
                <button
                  type="button"
                  className={plainButtonClass}
                  disabled={busy}
                  onClick={() =>
                    void act(async () => {
                      try {
                        const tools = await api.checkMcp(connection.id);
                        setMessage(`${connection.name} · ${tools.length} 个工具`);
                      } finally {
                        await connections.reload();
                      }
                    })
                  }
                >
                  测试连接
                </button>
                <button
                  type="button"
                  className={`${plainButtonClass} text-danger`}
                  disabled={busy}
                  onClick={() =>
                    void act(async () => {
                      await api.deleteMcp(connection.id);
                      await connections.reload();
                    })
                  }
                >
                  删除
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </GroupedSection>
  );
}

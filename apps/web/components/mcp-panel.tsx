import type { ApiClient } from "../lib/api.ts";
import { AddMcpConnection } from "@prism/protocol";
import { useState } from "react";
import { errorMessage } from "../lib/api.ts";
import { useResource } from "../lib/use-api.ts";

const input = "mt-1 w-full rounded-lg border border-border bg-background p-2";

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
    <section className="space-y-3 border-t border-border p-4 text-sm">
      <h2 className="font-medium">远程 MCP</h2>
      <form
        className="space-y-2"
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
        <label className="block">
          名称
          <input
            className={input}
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
        </label>
        <label className="block">
          MCP 地址
          <input
            className={input}
            type="url"
            value={url}
            onChange={(event) => setUrl(event.target.value)}
          />
        </label>
        <label className="block">
          认证
          <select
            className={input}
            value={auth}
            onChange={(event) =>
              setAuth(event.target.value === "bearer" ? "bearer" : "oauth")
            }
          >
            <option value="oauth">OAuth</option>
            <option value="bearer">Bearer Token</option>
          </select>
        </label>
        {auth === "bearer" && (
          <label className="block">
            令牌
            <input
              className={input}
              type="password"
              autoComplete="off"
              value={token}
              onChange={(event) => setToken(event.target.value)}
            />
          </label>
        )}
        <button className="rounded-lg bg-surface px-3 py-2" disabled={busy}>
          添加连接
        </button>
      </form>
      {(error || connections.error) && (
        <p role="alert" className="text-danger">
          {error || connections.error}
        </p>
      )}
      {message && <p role="status">{message}</p>}
      {connections.data?.map((connection) => (
        <div
          key={connection.id}
          className="space-y-2 rounded-lg border border-border p-3"
        >
          <p className="font-medium">
            {connection.name} · {connection.connected ? "已连接" : "未连接"}
          </p>
          <p className="break-all text-muted">{connection.url}</p>
          <div className="flex flex-wrap gap-3">
            {connection.auth === "oauth" && (
              <button
                type="button"
                disabled={busy}
                onClick={() =>
                  void act(async () => {
                    const { authorizationUrl } = await api.authorizeMcp(connection.id);
                    location.assign(authorizationUrl);
                  })
                }
              >
                授权
              </button>
            )}
            <button
              type="button"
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
              className="text-danger"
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
        </div>
      ))}
    </section>
  );
}

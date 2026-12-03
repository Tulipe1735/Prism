import type { ModelSettingsView } from "@prism/protocol";
import type { ApiClient } from "../lib/api.ts";
import { UpdateModelSettingsRequest } from "@prism/protocol";
import { type FormEvent, useState } from "react";
import { errorMessage } from "../lib/api.ts";

type SaveState =
  | { state: "idle" }
  | { state: "saving" }
  | { state: "saved" }
  | { state: "failed"; message: string };

const inputClass =
  "mt-1 h-10 w-full rounded-lg border border-border bg-background px-3 text-base outline-none focus:border-accent";

export function SettingsForm({
  api,
  initial,
  onSaved,
}: {
  api: ApiClient;
  initial: ModelSettingsView;
  onSaved: (settings: ModelSettingsView) => void;
}) {
  const [baseUrl, setBaseUrl] = useState(initial.baseUrl ?? "");
  const [model, setModel] = useState(initial.model ?? "");
  const [apiKey, setApiKey] = useState("");
  const [save, setSave] = useState<SaveState>({ state: "idle" });

  async function submit(event: FormEvent): Promise<void> {
    event.preventDefault();
    const request = UpdateModelSettingsRequest.safeParse({
      baseUrl: baseUrl.trim(),
      model: model.trim(),
      apiKey: apiKey.trim() || undefined,
    });
    if (!request.success) {
      setSave({ state: "failed", message: "请填写有效的 Base URL 和模型名" });
      return;
    }
    setSave({ state: "saving" });
    try {
      onSaved(await api.updateModelSettings(request.data));
      setApiKey("");
      setSave({ state: "saved" });
    } catch (caught) {
      setSave({ state: "failed", message: errorMessage(caught) });
    }
  }

  return (
    // The protocol schema validates, so the browser's own URL check stays out of the way.
    <form
      noValidate
      onSubmit={(event) => void submit(event)}
      className="flex flex-col gap-4 p-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-medium">模型连接</h3>
        <button
          type="button"
          disabled={save.state === "saving"}
          className="rounded-lg bg-surface px-3 py-2 text-sm font-medium"
          onClick={() => {
            setBaseUrl("http://127.0.0.1:3425/v1");
            setModel("");
            setApiKey("magpie-prism");
            setSave({ state: "idle" });
          }}
        >
          使用 Magpie
        </button>
      </div>
      {baseUrl === "http://127.0.0.1:3425/v1" && (
        <p className="text-sm text-muted">
          如果 Magpie 和 Prism
          服务端在不同机器上，请改填服务端可访问的网关地址和专用网关密钥。模型填 Magpie
          中显示的完整 ID。
        </p>
      )}
      <label className="block text-sm font-medium">
        Base URL
        <input
          type="url"
          inputMode="url"
          autoCapitalize="off"
          autoCorrect="off"
          spellCheck={false}
          value={baseUrl}
          onChange={(event) => setBaseUrl(event.target.value)}
          placeholder="https://api.deepseek.com"
          className={inputClass}
        />
      </label>
      <label className="block text-sm font-medium">
        模型
        <input
          autoCapitalize="off"
          autoCorrect="off"
          spellCheck={false}
          value={model}
          onChange={(event) => setModel(event.target.value)}
          placeholder="deepseek-chat"
          className={inputClass}
        />
      </label>
      <label className="block text-sm font-medium">
        <span className="flex items-center justify-between">
          API key
          <span
            className={`text-xs ${initial.keySet ? "text-success" : "text-warning"}`}
          >
            {initial.keySet ? "已设置" : "未设置"}
          </span>
        </span>
        <input
          type="password"
          autoComplete="off"
          value={apiKey}
          onChange={(event) => setApiKey(event.target.value)}
          placeholder={initial.keySet ? "留空保持不变" : ""}
          className={inputClass}
        />
      </label>
      <div className="flex items-center gap-3">
        <button
          type="submit"
          disabled={save.state === "saving"}
          className="h-10 rounded-lg bg-accent px-5 text-sm font-medium text-accent-foreground disabled:opacity-50"
        >
          保存
        </button>
        {save.state === "saved" && <span className="text-sm text-success">已保存</span>}
        {save.state === "failed" && (
          <span className="min-w-0 text-sm break-all text-danger">{save.message}</span>
        )}
      </div>
    </form>
  );
}

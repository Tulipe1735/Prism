import type { DiscoverSkillsResponse } from "@prism/protocol";
import type { ApiClient } from "../lib/api.ts";
import { useState } from "react";
import { errorMessage } from "../lib/api.ts";
import { useResource } from "../lib/use-api.ts";

export function SkillsPanel({
  api,
  onRunnerSkillDeleted,
}: {
  api: ApiClient;
  onRunnerSkillDeleted: () => Promise<void>;
}) {
  const skills = useResource(api.listSkills);
  const [source, setSource] = useState("");
  const [preview, setPreview] = useState<DiscoverSkillsResponse>();
  const [selected, setSelected] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function act(run: () => Promise<void>): Promise<void> {
    setBusy(true);
    setError("");
    try {
      await run();
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="space-y-3 border-t border-border p-4">
      <h2 className="font-medium">Skills</h2>
      <form
        className="space-y-2"
        onSubmit={(event) => {
          event.preventDefault();
          void act(async () => {
            const result = await api.discoverSkills(source);
            setPreview(result);
            setSelected(
              result.skills.length === 1 ? [result.skills[0]!.directory] : [],
            );
          });
        }}
      >
        <label className="block text-sm">
          GitHub 仓库或 npm 包
          <input
            className="mt-1 w-full rounded-lg border border-border bg-background p-2"
            value={source}
            placeholder="owner/repo 或 npm:@scope/package"
            onChange={(event) => {
              setSource(event.target.value);
              setPreview(undefined);
            }}
          />
        </label>
        <button
          className="rounded-lg bg-surface px-3 py-2 text-sm"
          disabled={busy || !source.trim()}
        >
          查找 Skills
        </button>
      </form>
      {preview && (
        <div className="space-y-2">
          {"packageName" in preview.source && (
            <p className="break-all text-sm text-muted">
              {preview.source.packageName}@{preview.source.version}
            </p>
          )}
          {preview.skills.length === 0 && (
            <p className="text-sm">没有找到 SKILL.md。</p>
          )}
          {preview.skills.map(({ name, directory, description }) => (
            <label key={directory} className="flex items-start gap-2 text-sm">
              <input
                type="checkbox"
                checked={selected.includes(directory)}
                disabled={busy}
                onChange={(event) =>
                  setSelected((current) =>
                    event.target.checked
                      ? [...current, directory]
                      : current.filter((path) => path !== directory),
                  )
                }
              />
              <span>
                <strong>{name}</strong> {description}
              </span>
            </label>
          ))}
          {preview.skills.length > 0 && (
            <button
              type="button"
              className="rounded-lg bg-accent px-3 py-2 text-sm text-accent-foreground"
              disabled={busy || selected.length === 0}
              onClick={() =>
                void act(async () => {
                  const installed = await api.installSkills({
                    source: preview.source,
                    directories: selected,
                  });
                  await skills.reload();
                  setPreview(undefined);
                  if (installed.length < selected.length)
                    setError("同名 Skill 已存在，现有安装保留。");
                })
              }
            >
              安装所选 Skills
            </button>
          )}
        </div>
      )}
      {(error || skills.error) && (
        <p role="alert" className="text-sm text-danger">
          {error || skills.error}
        </p>
      )}
      {skills.data?.map((skill) => (
        <div
          key={skill.id}
          className="space-y-2 rounded-lg border border-border p-3 text-sm"
        >
          <p className="font-medium">{skill.name}</p>
          {"packageName" in skill.source && (
            <p className="break-all text-muted">
              {skill.source.packageName}@{skill.source.version}
            </p>
          )}
          {"type" in skill.source && skill.source.type === "runner" && (
            <p className="break-all text-muted">Runner · {skill.source.cliName}</p>
          )}
          <p className="text-muted">{skill.description}</p>
          <div className="flex flex-wrap gap-3">
            <label className="flex items-center gap-1">
              <input
                type="checkbox"
                checked={skill.enabled}
                disabled={busy}
                onChange={(event) => {
                  const enabled = event.target.checked;
                  void act(async () => {
                    await api.setSkillEnabled(skill.id, enabled);
                    await skills.reload();
                  });
                }}
              />
              启用
            </label>
            <button
              type="button"
              disabled={busy}
              onClick={() =>
                void act(async () => {
                  await api.refreshSkill(skill.id);
                  await skills.reload();
                })
              }
            >
              更新
            </button>
            <button
              type="button"
              className="text-danger"
              disabled={busy}
              onClick={() =>
                void act(async () => {
                  await api.deleteSkill(skill.id);
                  await skills.reload();
                  if ("type" in skill.source && skill.source.type === "runner")
                    await onRunnerSkillDeleted();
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

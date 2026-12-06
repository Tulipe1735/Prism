import type { DiscoverSkillsResponse } from "@prism/protocol";
import type { ApiClient } from "../lib/api.ts";
import { useState } from "react";
import { errorMessage } from "../lib/api.ts";
import {
  fieldLabelClass,
  inputClass,
  plainButtonClass,
  primaryButtonClass,
  secondaryButtonClass,
} from "../lib/ui.ts";
import { useResource } from "../lib/use-api.ts";
import { GroupedSection } from "./grouped-section.tsx";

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
    <GroupedSection title="Skills">
      <form
        className="flex flex-col gap-3 p-4"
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
        <label className={fieldLabelClass}>
          GitHub 仓库或 npm 包
          <input
            className={inputClass}
            value={source}
            autoCapitalize="off"
            autoCorrect="off"
            spellCheck={false}
            placeholder="owner/repo 或 npm:@scope/package"
            onChange={(event) => {
              setSource(event.target.value);
              setPreview(undefined);
            }}
          />
        </label>
        <button className={secondaryButtonClass} disabled={busy || !source.trim()}>
          查找 Skills
        </button>
      </form>
      {preview && (
        <div className="flex animate-fade-in flex-col gap-3 border-t border-border p-4">
          {"packageName" in preview.source && (
            <p className="font-mono text-[13px] break-all text-muted">
              {preview.source.packageName}@{preview.source.version}
            </p>
          )}
          {preview.skills.length === 0 && (
            <p className="text-[15px] text-muted">没有找到 SKILL.md。</p>
          )}
          {preview.skills.map(({ name, directory, description }) => (
            <label key={directory} className="flex items-start gap-3 text-[15px]">
              <input
                type="checkbox"
                className="mt-1 size-[18px] shrink-0"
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
              <span className="min-w-0">
                <span className="block font-semibold">{name}</span>
                <span className="block text-[13px] text-muted">{description}</span>
              </span>
            </label>
          ))}
          {preview.skills.length > 0 && (
            <button
              type="button"
              className={primaryButtonClass}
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
        <p
          role="alert"
          className="border-t border-border px-4 py-3 text-sm text-danger"
        >
          {error || skills.error}
        </p>
      )}
      {skills.data && skills.data.length > 0 && (
        <ul className="divide-y divide-border border-t border-border">
          {skills.data.map((skill) => (
            <li key={skill.id} className="px-4 py-3">
              <div className="flex items-start gap-3">
                <div className="min-w-0 flex-1">
                  <p className="text-[15px] font-semibold">{skill.name}</p>
                  {"packageName" in skill.source && (
                    <p className="font-mono text-xs break-all text-muted">
                      {skill.source.packageName}@{skill.source.version}
                    </p>
                  )}
                  {"type" in skill.source && skill.source.type === "runner" && (
                    <p className="text-xs break-all text-muted">
                      Runner · {skill.source.cliName}
                    </p>
                  )}
                  <p className="mt-1 text-[13px] text-muted">{skill.description}</p>
                </div>
                <input
                  type="checkbox"
                  className="switch"
                  aria-label={`启用 ${skill.name}`}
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
              </div>
              <div className="mt-1 flex gap-5">
                <button
                  type="button"
                  className={plainButtonClass}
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
                  className={`${plainButtonClass} text-danger`}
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
            </li>
          ))}
        </ul>
      )}
    </GroupedSection>
  );
}
